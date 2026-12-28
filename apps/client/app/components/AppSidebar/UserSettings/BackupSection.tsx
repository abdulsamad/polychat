import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { ArchiveIcon, ArchiveRestoreIcon, DownloadIcon } from 'lucide-react';

import { workspaceReadyAtom } from '@/store';
import { Button } from '@/components/ui/button';
import { restoreReportAtom, runningRestoreAtom } from '@/utils/backup/running-restore';
import { getLastBackupTime } from '@/utils/storage';

import CreateBackupDialog from './CreateBackupDialog';
import { describeProgress, TaskProgress } from './BackupShared';
import RestoreBackupDialog from './RestoreBackupDialog';

interface BackupSectionProps {
  sectionRef: Ref<HTMLElement>;
  /** Kept by Settings, which also opens it before everything is deleted. */
  isBackingUp: boolean;
  onBackingUpChange: (isBackingUp: boolean) => void;
}

const BackupSection = ({ sectionRef, isBackingUp, onBackingUpChange }: BackupSectionProps) => {
  const descriptionId = useId();
  const isReady = useAtomValue(workspaceReadyAtom);
  const [lastBackup, setLastBackup] = useState<number | null>();
  // Counted, so choosing the same file again starts over.
  const [picked, setPicked] = useState<{ file: File; count: number } | null>(null);
  const pickCount = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const pickFile = () => inputRef.current?.click();

  // One that went on while Settings was closed. Its own dialog is gone, and one that opened by
  // itself would cover everything else here.
  const running = useAtomValue(runningRestoreAtom);
  const restore = picked ? null : running;
  const [report, setReport] = useAtom(restoreReportAtom);
  useEffect(() => () => setReport(null), [setReport]);
  const restoreButtonRef = useRef<HTMLButtonElement>(null);
  const hasStopped = useRef(false);
  useEffect(() => {
    if (running || !hasStopped.current) return;
    // The button pressed is gone.
    hasStopped.current = false;
    restoreButtonRef.current?.focus();
  }, [running]);

  // Settings can close with the dialog open, which must not be there the next time.
  const onBackingUpChangeRef = useRef(onBackingUpChange);
  onBackingUpChangeRef.current = onBackingUpChange;
  useEffect(() => () => onBackingUpChangeRef.current(false), []);

  useEffect(() => {
    if (!isReady || isBackingUp) return;
    let isCurrent = true;
    getLastBackupTime()
      .then((time) => isCurrent && setLastBackup(time))
      .catch((error) => console.error('Failed to read when the last backup was made', error));
    return () => {
      isCurrent = false;
    };
  }, [isBackingUp, isReady]);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="outline-none scroll-mt-4 rounded-xl border border-border/60 bg-muted/20 p-4">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <ArchiveIcon className="size-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold">Backup</h2>
          <p id={descriptionId} className="text-xs text-muted-foreground">
            Your chats are kept only in this browser. Save a copy, or move everything to a new
            device. API keys are not included.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          className="pointer-coarse:h-11"
          aria-describedby={descriptionId}
          disabled={!isReady || Boolean(running)}
          onClick={() => onBackingUpChange(true)}>
          <DownloadIcon className="mr-2 size-4" />
          Back up everything
        </Button>
        <Button
          ref={restoreButtonRef}
          type="button"
          variant="outline"
          className="pointer-coarse:h-11"
          disabled={!isReady || Boolean(running)}
          onClick={pickFile}>
          <ArchiveRestoreIcon className="mr-2 size-4" />
          Restore from a backup
        </Button>
      </div>
      <p role="status" className="sr-only">
        {restore ? describeProgress('Restoring', restore.progress) : ''}
      </p>
      {restore && (
        <div className="mt-3 grid gap-2">
          <TaskProgress title="Restoring" progress={restore.progress} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start pointer-coarse:h-11"
            onClick={() => {
              hasStopped.current = true;
              restore.stop();
            }}>
            Stop
          </Button>
        </div>
      )}
      {/* Mounted from the start: a live region added with its text is often not read. */}
      <p role="status" className="text-sm not-empty:mt-3">
        {report && !picked && (
          <>
            <span className="font-medium">{report.title}</span>
            <span className="block text-xs text-muted-foreground">{report.text}</span>
          </>
        )}
      </p>
      {lastBackup !== undefined && (
        <p className="mt-2 text-xs text-muted-foreground">
          {lastBackup === null
            ? 'No backup made here yet'
            : `Last backup: ${new Date(lastBackup).toLocaleDateString(undefined, { dateStyle: 'medium' })}`}
        </p>
      )}
      {/* No `accept`: phones grey out .gz files when asked for them by name. */}
      <input
        ref={inputRef}
        type="file"
        hidden
        aria-label="Backup file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be picked again.
          event.target.value = '';
          if (!file) return;
          setReport(null);
          setPicked({ file, count: (pickCount.current += 1) });
        }}
      />
      {isBackingUp && isReady && (
        <CreateBackupDialog
          onClose={() => onBackingUpChange(false)}
          onRestoreInstead={() => {
            onBackingUpChange(false);
            pickFile();
          }}
        />
      )}
      {picked && (
        <RestoreBackupDialog
          key={picked.count}
          file={picked.file}
          onClose={() => setPicked(null)}
          onPickAnother={pickFile}
        />
      )}
    </section>
  );
};

export default BackupSection;
