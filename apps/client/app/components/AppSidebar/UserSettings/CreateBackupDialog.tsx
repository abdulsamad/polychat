import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import useScreenWakeLock from '@/hooks/useScreenWakeLock';
import { downloadBlob } from '@/utils';
import type { BackupPart, BackupProgress, BackupResult } from '@/utils/backup';
import { describeCreateError, describeMissingChats, loadBackup } from '@/utils/backup/messages';
import { OldChatsNote } from '@/components/MoveOldChats';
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
  InlineButton,
  SignedOutNote,
  TaskProgress,
  useTaskFocus,
  withItem,
} from './BackupShared';

interface CreateBackupDialogProps {
  onClose: () => void;
  /** Opens the file picker to restore a backup. */
  onRestoreInstead: () => void;
}

type SavedBackup = BackupResult & { name: string };

const getFileName = () => {
  const now = new Date();
  const [month, day] = [now.getMonth() + 1, now.getDate()].map((n) => `${n}`.padStart(2, '0'));
  return `polychat-backup-${now.getFullYear()}-${month}-${day}.jsonl.gz`;
};

const download = ({ file, name }: SavedBackup) => downloadBlob(file, name);

const READY = 'Your backup is ready';

/** Mount it anew each time, so it starts from what is here now. */
const CreateBackupDialog = ({ onClose, onRestoreInstead }: CreateBackupDialogProps) => {
  const [parts, setParts] = useState<BackupPart[] | null>(null);
  const [skipped, setSkipped] = useState<ReadonlySet<BackupSectionId>>(new Set());
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [result, setResult] = useState<SavedBackup | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [task, setTask] = useState<AbortController | null>(null);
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

  useEffect(() => {
    let isCurrent = true;
    loadBackup()
      .then(({ getBackupParts }) => getBackupParts())
      .then((found) => isCurrent && setParts(found))
      .catch((loadError) => {
        console.error('Failed to read what to back up', loadError);
        if (isCurrent) setError(describeCreateError(loadError, { isReading: true }));
      });
    return () => {
      isCurrent = false;
    };
  }, [attempt]);

  const start = async (included: readonly BackupPart[]) => {
    keepStorage();
    const controller = new AbortController();
    setTask(controller);
    setError('');
    setProgress(null);
    try {
      const { createBackup } = await loadBackup();
      const made = {
        ...(await createBackup(included, { onProgress: setProgress, signal: controller.signal })),
        name: getFileName(),
      };
      download(made);
      setResult(made);
      // Settings was closed meanwhile, as the browser's back button does.
      if (!isMounted.current) {
        toast.success(READY, { description: 'Check your downloads for the file.' });
      }
    } catch (backupError) {
      if (controller.signal.aborted) return;
      console.error('Failed to back up', backupError);
      const text = describeCreateError(backupError);
      setError(text);
      if (!isMounted.current) toast.error(text);
    } finally {
      setTask(null);
    }
  };

  const included = parts?.filter(({ id }) => !skipped.has(id)) ?? [];
  const missingChats = parts && describeMissingChats(parts);

  const footer = task ? (
    <DialogButton key="stop" ref={mainButtonRef} variant="outline" onClick={() => task.abort()}>
      Stop
    </DialogButton>
  ) : result ? (
    <>
      <DialogButton variant="outline" onClick={() => download(result)}>
        Download again
      </DialogButton>
      <DialogButton key="done" ref={mainButtonRef} onClick={onClose}>
        Done
      </DialogButton>
    </>
  ) : (
    <>
      <DialogButton variant="outline" onClick={onClose}>
        Cancel
      </DialogButton>
      {error && !parts ? (
        <DialogButton
          onClick={() => {
            setError('');
            setAttempt((count) => count + 1);
          }}>
          Try again
        </DialogButton>
      ) : (
        <DialogButton
          key="start"
          ref={mainButtonRef}
          aria-describedby={`${signedOutId} ${noteId}`}
          disabled={!included.length}
          onClick={() => void start(included)}>
          Back up
        </DialogButton>
      )}
    </>
  );

  return (
    <Dialog open onOpenChange={() => (task ? task.abort() : onClose())}>
      <BackupDialogContent
        returnFocus={returnFocus}
        isRunning={isRunning}
        status={task ? describeProgress('Backing up', progress) : result ? READY : ''}
        footer={footer}>
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{result ? READY : 'Back up everything'}</DialogTitle>
          <DialogDescription className="break-words">
            {result
              ? `Check your downloads for ${result.name} (${formatBytes(result.file.size)}). Keep a copy somewhere other than this device. No need to open it: to use it, go to Settings > Backup and choose Restore.`
              : 'Saves everything you have here to one file, for safekeeping or a new device.'}
          </DialogDescription>
        </DialogHeader>
        {task ? (
          <TaskProgress title="Backing up" progress={progress} />
        ) : result ? (
          result.warnings.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {result.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )
        ) : parts ? (
          <>
            <SignedOutNote id={signedOutId}>
              You're signed out, so this covers only what you made signed out.
            </SignedOutNote>
            <OldChatsNote about="backup">
              {missingChats && (
                <p className="text-sm">
                  {missingChats} Lost your chats?{' '}
                  <InlineButton onClick={onRestoreInstead}>Restore from a backup</InlineButton>{' '}
                  instead.
                </p>
              )}
            </OldChatsNote>
            <ContentList>
              {parts.map(({ id, label, content, bytes }) =>
                bytes === undefined ? (
                  <ContentRow key={id} label={label} content={content} />
                ) : (
                  <ChoiceRow
                    key={id}
                    isChecked={!skipped.has(id)}
                    onChange={(isIncluded) =>
                      setSkipped((current) => withItem(current, id, !isIncluded))
                    }>
                    <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-4 gap-y-0.5">
                      <span className="font-medium">{label}</span>
                      <span className="text-muted-foreground">
                        {content}, {formatBytes(bytes)}
                      </span>
                    </span>
                  </ChoiceRow>
                )
              )}
            </ContentList>
            <p id={noteId} className="text-xs text-muted-foreground">
              API keys and incognito chats are never included. The file isn't locked: anyone who has
              it can read your chats, so keep it private.
            </p>
          </>
        ) : (
          !error && <TaskProgress title="Looking at what you have" progress={null} />
        )}
        {error && !task && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </BackupDialogContent>
    </Dialog>
  );
};

export default CreateBackupDialog;
