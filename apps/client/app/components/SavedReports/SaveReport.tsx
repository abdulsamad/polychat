import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { ShieldAlertIcon, TriangleAlertIcon } from 'lucide-react';
import { toast } from 'sonner';

import {
  changeSavedReportsAtom,
  savedReportsAtom,
  savedReportsViewAtom,
} from '@/store/saved-reports';
import { Output, PythonStatus } from '@/components/Message/PythonOutput';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { usePythonWork } from '@/hooks/usePythonWork';
import {
  addReport,
  findEarlier,
  getFreeName,
  getNameProblem,
  replaceReport,
  REPORTS_LIMIT_TEXT,
} from '@/utils/saved-reports/list';
import type { ReportToSave } from '@/utils/saved-reports/prepare';
import { CannotSaveError, proveReport, type ProvenReport } from '@/utils/saved-reports/prove';
import { parseSavedReport } from '@/utils/saved-reports/schema';
import { MAX_SAVED_REPORTS } from '@/utils/saved-reports/limits';
import { listNames } from '@/utils/saved-reports/words';
import Fold from './Fold';
import { bodyClassName, describeSaveError, SAVED_TOAST_ID } from './shared';

interface SaveReportProps {
  from: ReportToSave;
  /** `then` runs once it has closed. */
  onClose: (then?: () => void) => void;
}

const SaveReport = ({ from, onClose }: SaveReportProps) => {
  const saved = useAtomValue(savedReportsAtom) ?? [];
  const change = useSetAtom(changeSavedReportsAtom);
  const store = useStore();
  const formId = useId();
  const [suggestedName] = useState(() => getFreeName(from.suggestedName, saved));
  const [name, setName] = useState(suggestedName);
  const [showsNameProblem, setShowsNameProblem] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { state, start } = usePythonWork<ProvenReport>();
  const nameRef = useRef<HTMLInputElement>(null);
  const earlier = findEarlier(
    saved,
    from.runs.map(({ code }) => code),
    from.suggestedName
  );
  const [wantsToReplace, setWantsToReplace] = useState(false);
  const replaced = wantsToReplace ? earlier : undefined;
  const nameProblem = showsNameProblem ? getNameProblem(name, saved, replaced?.id) : undefined;
  const isFull = saved.length >= MAX_SAVED_REPORTS && !replaced;
  const isChecking = state.status === 'running';
  const error = state.status === 'failed' ? state.error : undefined;
  const shownProblem = isFull
    ? REPORTS_LIMIT_TEXT
    : error instanceof Error
      ? error.message
      : problem;

  // Its code can't be saved, whatever is pressed. The focused Save button is gone then.
  const refusal = error instanceof CannotSaveError ? error : undefined;
  const refusalRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refusal) refusalRef.current?.focus();
  }, [refusal]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (isChecking) return;
    if (getNameProblem(name, saved, replaced?.id)) {
      setShowsNameProblem(true);
      nameRef.current?.focus();
      return;
    }
    setProblem(undefined);
    // It runs once before it is saved, so a report that can't work is never kept.
    const proven = await start(from.files, (run, signal) => proveReport(from, run, signal));
    // Closed meanwhile, or another account was opened, which is no longer asking for it.
    const isOpen = () => {
      const view = store.get(savedReportsViewAtom);
      return view?.type === 'save' && view.from === from;
    };
    if (!proven || !isOpen()) return;
    const { steps, files, did, changesEachTime } = proven;
    const id = replaced?.id ?? crypto.randomUUID();
    const next = parseSavedReport({
      id,
      name: name.trim(),
      createdAt: Date.now(),
      steps,
      files,
      did,
      changesEachTime,
      chatId: from.chatId,
    });
    if (!next) {
      setProblem("This can't be saved as a report. Something in it is too big to keep.");
      return;
    }
    try {
      await change((current) =>
        replaced ? replaceReport(current, id, next) : addReport(current, next)
      );
    } catch (reason) {
      setProblem(describeSaveError("Couldn't save the report.", reason));
      return;
    }
    const announce = () =>
      toast.success(`${next.name} is saved`, {
        id: SAVED_TOAST_ID,
        description: changesEachTime
          ? 'Its results change with every run, as the code uses random numbers or the time.'
          : 'It was run again to check it. Find it under Saved reports in the sidebar.',
        action: {
          label: 'Open',
          onClick: ({ currentTarget }) => {
            // The toast gives focus back when it loses it, which would be to the page behind.
            currentTarget.blur();
            store.set(savedReportsViewAtom, { type: 'run', id });
          },
        },
      });
    if (isOpen()) onClose(announce);
    else announce();
  };

  if (refusal)
    return (
      <div className={bodyClassName}>
        <Alert
          ref={refusalRef}
          tabIndex={-1}
          variant="destructive"
          className="outline-none [overflow-wrap:anywhere]">
          <TriangleAlertIcon aria-hidden="true" className="size-4" />
          <AlertTitle className="leading-snug">This can't be saved as a report</AlertTitle>
          <AlertDescription className="text-foreground">{refusal.message}</AlertDescription>
        </Alert>
        <div className="grid gap-1 text-sm">
          <h3 className="font-medium">What you can do</h3>
          <p className="text-muted-foreground">
            Ask again in the chat, such as "Work this out from the file again, all in one step".
            Then save that reply.
          </p>
        </div>
        {refusal.details && (
          <Fold label="Show the error">
            <div className="text-xs">
              <Output label="Error" failed>
                {refusal.details}
              </Output>
            </div>
          </Fold>
        )}
        <Button type="button" className="self-end pointer-coarse:h-11" onClick={() => onClose()}>
          Back to the chat
        </Button>
      </div>
    );

  return (
    <form noValidate onSubmit={(event) => void save(event)} className={bodyClassName}>
      <div className="grid gap-1.5">
        <label htmlFor={`${formId}-name`} className="text-sm font-medium">
          Name
        </label>
        <Input
          ref={nameRef}
          id={`${formId}-name`}
          value={name}
          autoComplete="off"
          required
          // It is saved under the name it had when Save was pressed.
          readOnly={isChecking}
          aria-invalid={Boolean(nameProblem)}
          aria-describedby={nameProblem ? `${formId}-name-problem` : undefined}
          className="aria-[invalid=true]:border-destructive pointer-coarse:h-11"
          // The suggested name is there to type over.
          onFocus={(event) => {
            if (name === suggestedName) event.currentTarget.select();
          }}
          onChange={(event) => setName(event.target.value)}
        />
        {nameProblem && (
          <p id={`${formId}-name-problem`} role="alert" className="text-xs text-destructive">
            {nameProblem}
          </p>
        )}
      </div>

      <div className="grid gap-1 text-sm">
        <h3 className="font-medium">What is kept</h3>
        <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
          <li>The Python code of this reply</li>
          <li>
            The names of the files it opens, and of their sheets and columns, with a code to
            recognize the same file
          </li>
          <li>
            How many rows they have, and for each column: how many cells are filled, blank, zero or
            negative, how many different ones there are, the first and last date, the total and
            largest number, and how those are written
          </li>
          <li>How often words from the code are in your file</li>
          <li>
            How many rows found a match or were left out, and how many cells turned blank, when the
            code ran, and whether its results change each time
          </li>
          <li>
            When you last ran it and on which file{from.chatId && ', and the chat it is from'}
          </li>
        </ul>
        <p className="font-medium">The file itself, its rows and these results are not kept.</p>
        {from.madeFiles.length > 0 && (
          <p className="text-muted-foreground">
            {listNames(from.madeFiles)} came from an earlier reply in this chat. If this report
            opens {from.madeFiles.length === 1 ? 'it' : 'them'}, you will need a new one each time.
          </p>
        )}
      </div>

      {earlier && (
        <label
          htmlFor={`${formId}-replace`}
          className="flex min-h-8 items-center gap-2.5 text-sm pointer-coarse:min-h-11">
          <Checkbox
            id={`${formId}-replace`}
            checked={wantsToReplace}
            disabled={isChecking}
            onCheckedChange={(checked) => {
              setWantsToReplace(checked === true);
              if (name === suggestedName || name === earlier.name)
                setName(checked === true ? earlier.name : suggestedName);
            }}
          />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            Replace the old one, "{earlier.name}"
          </span>
        </label>
      )}
      {from.isIncognito && (
        <Alert role="note">
          <ShieldAlertIcon aria-hidden="true" className="size-4" />
          <AlertTitle className="leading-snug">
            This chat is incognito, but a saved report stays
          </AlertTitle>
          <AlertDescription className="text-muted-foreground">
            What is listed above will be kept in this browser after the chat is gone, until you
            delete it.
          </AlertDescription>
        </Alert>
      )}
      {shownProblem && (
        <p role="alert" className="text-sm text-destructive">
          {shownProblem}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {isChecking && (
          <div className="grid min-w-0 basis-full gap-1 sm:flex-1 sm:basis-56">
            <p className="text-sm font-medium">Checking that it works on its own</p>
            <PythonStatus progress={state.progress} isAnnounced />
          </div>
        )}
        <Button
          type="button"
          variant="ghost"
          className="pointer-coarse:h-11"
          onClick={() => onClose()}>
          Cancel
        </Button>
        <Button
          type="submit"
          className="pointer-coarse:h-11"
          disabled={isFull}
          aria-disabled={isChecking}>
          {replaced ? 'Replace' : from.isIncognito ? 'Save and keep' : 'Save report'}
        </Button>
      </div>
    </form>
  );
};

export default SaveReport;
