import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { ChevronRightIcon, MessageSquareIcon, PencilIcon, Trash2Icon } from 'lucide-react';
import { NavLink } from 'react-router';

import {
  changeSavedReportsAtom,
  savedReportsAtom,
  savedReportsViewAtom,
} from '@/store/saved-reports';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import { getThreads } from '@/utils/lforage';
import {
  deleteReport,
  getNameProblem,
  renameReport,
  restoreReport,
  sortReports,
} from '@/utils/saved-reports/list';
import type { SavedReport } from '@/utils/saved-reports/schema';
import { countOf } from '@/utils/saved-reports/words';
import { bodyClassName, describeSaveError } from './shared';

const iconButton =
  'size-8 shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11';

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const describeReport = ({ files, createdAt, lastRun }: SavedReport) => {
  if (lastRun) return `Last run ${day.format(lastRun.time)} on ${lastRun.files.join(', ')}`;
  const made = files.length === 1 ? files[0].name : countOf(files.length, 'file');
  return `Made from ${made}, saved ${day.format(createdAt)}`;
};

/** The names of the chats that are still here, by id. */
const useChatNames = () => {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let isCurrent = true;
    getThreads().then(
      (threads) => {
        if (isCurrent)
          setNames(new Map(threads?.map(({ id, metadata }) => [id, metadata.name] as const)));
      },
      (error) => console.error('Failed to read the chats', error)
    );
    return () => {
      isCurrent = false;
    };
  }, []);
  return names;
};

const RenameForm = ({
  report,
  others,
  onSave,
  onCancel,
}: {
  report: SavedReport;
  others: readonly SavedReport[];
  onSave: (name: string) => void;
  onCancel: () => void;
}) => {
  const [name, setName] = useState(report.name);
  const [showsProblem, setShowsProblem] = useState(false);
  const problem = showsProblem ? getNameProblem(name, others, report.id) : undefined;
  const errorId = `rename-${report.id}`;
  useBackDismiss(onCancel, true);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (getNameProblem(name, others, report.id)) return setShowsProblem(true);
    onSave(name);
  };
  return (
    <form
      noValidate
      onSubmit={submit}
      // The dialog leaves this key to it, so only the rename ends.
      {...{ [OWN_ESCAPE_ATTRIBUTE]: '' }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onCancel();
      }}
      className="flex min-w-0 flex-1 flex-col gap-1.5 py-1">
      <span className="flex flex-wrap items-center justify-end gap-1.5">
        <Input
          autoFocus
          value={name}
          aria-label={`New name for ${report.name}`}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? errorId : undefined}
          autoComplete="off"
          className="h-8 min-w-0 flex-1 basis-56 aria-[invalid=true]:border-destructive pointer-coarse:h-11"
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setName(event.target.value)}
        />
        <span className="flex gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="pointer-coarse:h-11"
            onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" className="pointer-coarse:h-11">
            Rename
          </Button>
        </span>
      </span>
      {problem && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </form>
  );
};

const ReportsList = ({ focusId, onOpen }: { focusId?: string; onOpen: (id: string) => void }) => {
  const saved = useAtomValue(savedReportsAtom) ?? [];
  const change = useSetAtom(changeSavedReportsAtom);
  const setView = useSetAtom(savedReportsViewAtom);
  const chatNames = useChatNames();
  // Kept while the list is open, each with its own Undo.
  const [deleted, setDeleted] = useState<SavedReport[]>([]);
  const [renamingId, setRenamingId] = useState<string>();
  // Toasts are hidden from screen readers under an open dialog.
  const [status, setStatus] = useState<{ text: string; isProblem?: boolean }>();
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Which control takes focus once it is on the page, by its `data-focus`. */
  const nextFocus = useRef<string | null>(focusId ? `open:${focusId}` : null);
  useEffect(() => {
    if (!nextFocus.current) return;
    const target = bodyRef.current?.querySelector<HTMLElement>(
      `[data-focus="${CSS.escape(nextFocus.current)}"]`
    );
    if (!target) return;
    nextFocus.current = null;
    target.focus();
  });

  const attempt = async (
    update: (current: SavedReport[]) => SavedReport[],
    problem: string,
    onDone: () => void
  ) => {
    try {
      await change(update);
      onDone();
    } catch (error) {
      setStatus({ text: describeSaveError(problem, error), isProblem: true });
    }
  };

  const savedIds = new Set(saved.map(({ id }) => id));
  // Deleted ones keep their place in the list.
  const rows = sortReports([...saved, ...deleted.filter(({ id }) => !savedIds.has(id))]);

  return (
    <div ref={bodyRef} className={bodyClassName}>
      <p role="status" className={status?.isProblem ? 'text-sm text-destructive' : 'sr-only'}>
        {status?.text}
      </p>
      {rows.length ? (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {rows.map((report) => {
            const { id, name, chatId } = report;
            const chatName = chatId && chatNames.get(chatId);
            if (!savedIds.has(id)) {
              return (
                <li
                  key={id}
                  className="flex items-center gap-3 rounded-xl border border-dashed border-border/60 py-1.5 pr-1.5 pl-3">
                  <p className="min-w-0 flex-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    Deleted {name}.
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="shrink-0 pointer-coarse:h-11"
                    data-focus={`undo:${id}`}
                    aria-label={`Undo deleting ${name}`}
                    onClick={() =>
                      void attempt(
                        (current) => restoreReport(current, report),
                        `Couldn't bring back ${name}.`,
                        () => {
                          nextFocus.current = `open:${id}`;
                          setDeleted((current) => current.filter((other) => other.id !== id));
                          setStatus({ text: `${name} is back.` });
                        }
                      )
                    }>
                    Undo
                  </Button>
                </li>
              );
            }
            const endRename = () => {
              nextFocus.current = `rename:${id}`;
              setRenamingId(undefined);
            };
            return (
              <li key={id} className="rounded-xl border border-border/60 bg-card py-1 pr-1.5 pl-1">
                {renamingId === id ? (
                  <span className="flex pl-1">
                    <RenameForm
                      report={report}
                      others={saved}
                      onCancel={endRename}
                      onSave={(next) =>
                        void attempt(
                          (current) => renameReport(current, id, next),
                          `Couldn't rename ${name}.`,
                          () => {
                            endRename();
                            setStatus({ text: `Renamed to ${next.trim()}.` });
                          }
                        )
                      }
                    />
                  </span>
                ) : (
                  <>
                    <div className="flex items-center gap-x-1">
                      <Button
                        type="button"
                        variant="ghost"
                        data-focus={`open:${id}`}
                        className="h-auto min-h-11 min-w-0 flex-1 justify-start gap-3 rounded-lg px-2 py-1.5 text-left whitespace-normal active:scale-100"
                        onClick={() => onOpen(id)}>
                        <span className="min-w-0 flex-1">
                          <span className="block [overflow-wrap:anywhere]">{name}</span>
                          <span className="block text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
                            {describeReport(report)}
                          </span>
                        </span>
                        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={iconButton}
                        data-focus={`rename:${id}`}
                        title="Rename"
                        aria-label={`Rename ${name}`}
                        onClick={() => setRenamingId(id)}>
                        <PencilIcon />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={`${iconButton} hover:text-destructive`}
                        title="Delete"
                        aria-label={`Delete ${name}`}
                        onClick={() =>
                          void attempt(
                            (current) => deleteReport(current, id),
                            `Couldn't delete ${name}.`,
                            () => {
                              nextFocus.current = `undo:${id}`;
                              setDeleted((current) => [...current, report]);
                              setStatus({ text: `Deleted ${name}.` });
                            }
                          )
                        }>
                        <Trash2Icon />
                      </Button>
                    </div>
                    {chatName && (
                      <Button
                        asChild
                        variant="ghost"
                        size="sm"
                        className="flex h-7 w-fit max-w-full justify-start gap-1.5 px-2 text-xs font-normal text-muted-foreground hover:text-foreground pointer-coarse:h-11">
                        <NavLink to={`/${chatId}`} onClick={() => setView(null)}>
                          <MessageSquareIcon aria-hidden="true" className="size-3.5" />
                          <span className="truncate">From the chat {chatName}</span>
                        </NavLink>
                      </Button>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          Nothing saved yet. When a reply has worked on a data file with Python, press Save as
          report under it.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Kept only in this browser, and in your backups.
      </p>
    </div>
  );
};

export default ReportsList;
