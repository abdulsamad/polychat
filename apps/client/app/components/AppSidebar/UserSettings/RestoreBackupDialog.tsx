import { useEffect, useId, useRef, useState } from 'react';
import { useAtomValue, useStore } from 'jotai';

import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import useScreenWakeLock from '@/hooks/useScreenWakeLock';
import type { BackupProgress, BackupSummary, RestoreResult } from '@/utils/backup';
import {
  BackupLoadError,
  describeRestore,
  describeRestoreError,
  loadBackup,
} from '@/utils/backup/messages';
import { runningRestoreAtom, startRestore } from '@/utils/backup/running-restore';
import { keepStorage } from '@/utils/keep-storage';
import type { BackupSectionId } from '@/utils/storage-keys';

import {
  BackupDialogContent,
  ChoiceRow,
  ContentList,
  ContentRow,
  describeProgress,
  DialogButton,
  formatBytes,
  SignedOutNote,
  TaskProgress,
  useTaskFocus,
  withItem,
} from './BackupShared';

interface RestoreBackupDialogProps {
  file: File;
  onClose: () => void;
  onPickAnother: () => void;
}

const RestoreBackupDialog = ({ file, onClose, onPickAnother }: RestoreBackupDialogProps) => {
  const store = useStore();
  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [replacing, setReplacing] = useState<ReadonlySet<BackupSectionId>>(new Set());
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [error, setError] = useState<{ text: string; canRetry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Only this dialog's: none can be opened while a restore runs.
  const task = useAtomValue(runningRestoreAtom);
  const isRunning = Boolean(task);
  const isMounted = useRef(true);
  const returnFocus = useReturnFocus();
  const mainButtonRef = useTaskFocus(isRunning);
  const signedOutId = useId();
  const noteId = useId();
  useScreenWakeLock(isRunning);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const fail = (cause: unknown) => {
    setError({
      text: describeRestoreError(cause),
      canRetry: cause instanceof BackupLoadError,
    });
  };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const inspect = async () => {
      try {
        const { inspectBackup } = await loadBackup();
        const found = await inspectBackup(file, {
          signal,
          onProgress: (next) => !signal.aborted && setProgress(next),
        });
        if (signal.aborted) return;
        setSummary(found);
        setReplacing(
          new Set(
            found.contents.flatMap(({ id, question }) => (question?.isOnByDefault ? [id] : []))
          )
        );
      } catch (inspectError) {
        if (signal.aborted) return;
        console.error('Failed to read a backup', inspectError);
        fail(inspectError);
      }
    };
    void inspect();
    return () => controller.abort();
  }, [file, attempt]);

  const start = (contents: BackupSummary['contents']) => {
    keepStorage();
    void startRestore(store, {
      file,
      replacing,
      contents,
      // Settings may have closed meanwhile, as the browser's back button does.
      onEnd: (end) => {
        if (!isMounted.current) return false;
        if ('result' in end) setResult(end.result);
        else fail(end.error);
        return true;
      },
    });
  };

  const hasContent = Boolean(summary?.contents.length);
  const report = result && describeRestore(result);
  const title = report?.title ?? 'Restore from a backup';

  const footer = task ? (
    <DialogButton key="stop" ref={mainButtonRef} variant="outline" onClick={task.stop}>
      Stop
    </DialogButton>
  ) : result ? (
    <DialogButton key="done" ref={mainButtonRef} onClick={onClose}>
      Done
    </DialogButton>
  ) : (
    <>
      <DialogButton variant="outline" onClick={onClose}>
        Cancel
      </DialogButton>
      {error?.canRetry ? (
        <DialogButton
          key="retry"
          ref={mainButtonRef}
          onClick={() => {
            setError(null);
            setAttempt((count) => count + 1);
          }}>
          Try again
        </DialogButton>
      ) : error || (summary && !hasContent) ? (
        <DialogButton key="pick" ref={mainButtonRef} onClick={onPickAnother}>
          Choose another file
        </DialogButton>
      ) : (
        <DialogButton
          key="start"
          ref={mainButtonRef}
          aria-describedby={`${signedOutId} ${noteId}`}
          disabled={!summary}
          onClick={() => summary && start(summary.contents)}>
          Restore
        </DialogButton>
      )}
    </>
  );

  const status = task
    ? describeProgress('Restoring', task.progress)
    : report
      ? title
      : error
        ? ''
        : !summary
          ? 'Checking the file'
          : hasContent
            ? 'Ready to restore'
            : '';

  return (
    <Dialog open onOpenChange={() => (task ? task.stop() : onClose())}>
      <BackupDialogContent
        returnFocus={returnFocus}
        isRunning={isRunning}
        status={status}
        footer={footer}>
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-words">
            {report
              ? report.text
              : summary
                ? `Made ${summary.createdAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, ${formatBytes(summary.bytes)}`
                : file.name}
          </DialogDescription>
        </DialogHeader>
        {error && !task ? (
          <p role="alert" className="text-sm text-destructive">
            {error.text}
          </p>
        ) : task ? (
          <TaskProgress title="Restoring" progress={task.progress} />
        ) : result ? (
          <ContentList>
            {result.sections.map(({ id, label, summary: outcome, note }) => (
              <ContentRow key={id} label={label} content={outcome} detail={note} />
            ))}
          </ContentList>
        ) : summary ? (
          <>
            {summary.isIncomplete && (
              <p role="alert" className="text-sm text-destructive">
                This file is cut off or damaged. You can still restore what is listed here, but try
                another copy first if you have one.
              </p>
            )}
            {summary.unknown.length > 0 && (
              <p className="text-sm">
                Made by a newer PolyChat, so these stay out: {summary.unknown.join(', ')}. Reload
                the page to update.
              </p>
            )}
            {hasContent ? (
              <>
                <SignedOutNote id={signedOutId}>
                  You're signed out. If you use an account, sign in first: chats restored here won't
                  show there.
                </SignedOutNote>
                <ContentList>
                  {summary.contents.map(({ id, label, content, readable, unreadable, question }) =>
                    question ? (
                      <ChoiceRow
                        key={id}
                        isChecked={replacing.has(id)}
                        onChange={(isReplacing) =>
                          setReplacing((current) => withItem(current, id, isReplacing))
                        }>
                        <span>
                          <span className="font-medium">{question.text}</span>
                          <span className="block text-xs text-muted-foreground">
                            {question.hint}
                          </span>
                        </span>
                      </ChoiceRow>
                    ) : (
                      <ContentRow
                        key={id}
                        label={label}
                        content={content}
                        detail={
                          readable && unreadable ? `${unreadable} more can't be read` : undefined
                        }
                      />
                    )
                  )}
                </ContentList>
                <p id={noteId} className="text-xs text-muted-foreground">
                  Nothing {replacing.size ? 'else ' : ''}you have here is changed or removed.
                  Anything missing is added, including chats you deleted since. If a chat in the
                  file has messages yours doesn't, you get both, and the one from the file is marked
                  (restored).
                </p>
              </>
            ) : (
              <p className="text-sm">There is nothing in this backup to restore.</p>
            )}
          </>
        ) : (
          <TaskProgress
            title="Checking the file"
            progress={progress && { ...progress, label: '' }}
          />
        )}
      </BackupDialogContent>
    </Dialog>
  );
};

export default RestoreBackupDialog;
