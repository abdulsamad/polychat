import { useMemo, useState, type Ref } from 'react';
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  MessageSquarePlusIcon,
  TriangleAlertIcon,
} from 'lucide-react';

import ImageAttachment from '@/components/Message/ImageAttachment';
import { ChartFigure, Output, RunNote } from '@/components/Message/PythonOutput';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { downloadBlob, isDrawableImage } from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { toFileAttachment } from '@/utils/reply-parts';
import type { FinishedReport } from '@/utils/saved-reports/review';
import { askAboutResults, copyableResults, type StepResult } from '@/utils/saved-reports/run';
import type { SavedReport } from '@/utils/saved-reports/schema';
import { isFirstLook } from '@/utils/saved-reports/strings';
import { createZip } from '@/utils/zip';
import { DifferenceList, FactTables } from './Differences';
import Fold from './Fold';

const Part = ({ result }: { result: StepResult }) => {
  const { output, note, charts, files, stoppedAsBefore, wentFurther } = result;
  const attachments = useMemo(() => files?.map(toFileAttachment), [files]);
  return (
    <>
      {wentFurther && (
        <p className="text-sm text-foreground">
          Part of this ended in an error the first time and didn't now. The numbers after it may not
          compare with the old ones.
        </p>
      )}
      {output?.trim() && (
        <div className="min-w-0 [&_p]:sr-only">
          <Output label="Numbers">{output.trimEnd()}</Output>
        </div>
      )}
      {charts?.map((chart, at) => (
        <ChartFigure key={at} chart={chart} />
      ))}
      {note && <RunNote>{note}</RunNote>}
      {attachments?.map((attachment) => (
        <ImageAttachment
          key={attachment.id}
          attachment={attachment}
          compact={!isDrawableImage(attachment)}
        />
      ))}
      {stoppedAsBefore && (
        <p>
          Part of this ended in an error, as it did the first time. The rest went on from there.
        </p>
      )}
    </>
  );
};

const Parts = ({ results }: { results: readonly StepResult[] }) => (
  <div className="flex min-w-0 flex-col gap-3 text-xs text-muted-foreground [&_figure]:my-0">
    {results.map((result, at) => (
      <Part key={at} result={result} />
    ))}
    {!results.some(
      ({ output, charts, files }) => output?.trim() || charts?.length || files?.length
    ) && <p>The report ran and showed nothing.</p>}
  </div>
);

const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

interface ReportResultProps {
  ref: Ref<HTMLElement>;
  report: SavedReport;
  finished: FinishedReport;
  onAsk?: (text: string) => void;
}

/** What a run gave, and of which file, so it can't be taken for the first one's. */
const ReportResult = ({ ref, report, finished, onAsk }: ReportResultProps) => {
  const { outcome, files, differences, tables, time } = finished;
  const [note, setNote] = useState<{ text: string; isProblem?: boolean }>();
  const names = files.map(({ attachment }) => attachment.name);
  const from = `${names.join(', ')} on ${dayFormat.format(time)}`;
  const isFailed = outcome.status === 'failed';
  const text = useMemo(() => copyableResults(outcome), [outcome]);
  const made = outcome.results.flatMap((result) => result.files ?? []);
  const warnings = differences.filter(({ level }) => level === 'warn');
  const notes = differences.filter(({ level }) => level === 'note');
  const isLook = (
    { charts, files: madeHere, stoppedAsBefore, wentFurther }: StepResult,
    at: number
  ) =>
    at < outcome.results.length - 1 &&
    !charts?.length &&
    !madeHere?.length &&
    !stoppedAsBefore &&
    !wentFurther &&
    isFirstLook(report.steps[at].code);
  const looks = outcome.results.filter(isLook);

  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setNote({ text: 'Copied' }),
      () =>
        setNote({
          text: "Couldn't copy. Select the numbers and copy them yourself.",
          isProblem: true,
        })
    );
  const downloadAll = () => {
    const zip = createZip(
      made
        .map(toFileAttachment)
        .map(({ name, dataUrl }) => ({ name, bytes: decodeDataUrl(dataUrl) }))
    );
    const name = report.name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'report';
    downloadBlob(zip, `${name}.zip`);
    setNote({ text: 'Downloaded' });
  };

  const actions = [
    onAsk && {
      icon: MessageSquarePlusIcon,
      label: isFailed ? 'Ask how to fix this' : 'Ask about these results',
      onClick: () =>
        onAsk(askAboutResults({ name: report.name, files: names }, outcome, report.steps)),
    },
    !isFailed &&
      text && {
        icon: note?.text === 'Copied' ? CheckIcon : CopyIcon,
        label: 'Copy numbers',
        onClick: () => void copy(),
      },
    !isFailed &&
      made.length > 1 && { icon: DownloadIcon, label: 'Download all', onClick: downloadAll },
  ].filter((action) => typeof action === 'object');

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={`Results for ${names.join(', ')}`}
      className="flex min-w-0 flex-col gap-5 outline-none select-text">
      {isFailed ? (
        <Alert variant="destructive" role={undefined} className="grid gap-2">
          <TriangleAlertIcon aria-hidden="true" className="size-4" />
          <div className="grid gap-1.5">
            <AlertTitle className="mb-0 leading-snug">
              The report ended in an error, so there are no results
            </AlertTitle>
            <AlertDescription className="text-foreground [overflow-wrap:anywhere]">
              {outcome.explanation}
            </AlertDescription>
            <AlertDescription className="text-xs text-muted-foreground">{from}</AlertDescription>
          </div>
        </Alert>
      ) : (
        <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
          <h3 className="font-semibold">Results for {names.join(', ')}</h3>
          <p className="text-sm text-muted-foreground">
            Made from {from}. The text in your old chat is not updated.
          </p>
          {report.changesEachTime && (
            <p className="text-sm">
              The code uses random numbers or the time, so the results change with every run.
            </p>
          )}
        </div>
      )}
      {warnings.length > 0 && (
        <section
          aria-label="What to check"
          className="grid min-w-0 gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
          <h4 className="text-sm font-semibold">
            {isFailed ? 'What to check in your file' : 'Check before you use these numbers'}
          </h4>
          <DifferenceList differences={warnings} />
        </section>
      )}
      {tables.some((ofFile) => ofFile.length) && (
        <section aria-label="Beside the first file" className="grid min-w-0 gap-3">
          <div className="grid gap-1">
            <h4 className="text-sm font-semibold">Does your file look right?</h4>
            <p className="text-sm text-muted-foreground">
              {isFailed
                ? 'It was compared with the first one.'
                : 'Not every change can be noticed, so check that the results make sense too.'}
            </p>
          </div>
          {tables.map((ofFile, at) => (
            <FactTables key={at} tables={ofFile} now={names[at]} before={report.files[at].name} />
          ))}
        </section>
      )}
      {!isFailed && (
        <>
          <Parts results={outcome.results.filter((result) => !looks.includes(result))} />
          {looks.some(({ output }) => output?.trim()) && (
            <Fold label="Show the first look at the file">
              <Parts results={looks} />
            </Fold>
          )}
        </>
      )}
      {notes.length > 0 && <DifferenceList differences={notes} />}
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {actions.map(({ icon: Icon, label, onClick }) => (
            <Button
              key={label}
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 pointer-coarse:h-11"
              onClick={onClick}>
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </Button>
          ))}
          <p
            role="status"
            className={`text-sm ${note?.isProblem ? 'text-destructive' : 'text-muted-foreground'}`}>
            {note?.text}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          {onAsk
            ? 'Asking puts this in your message. You send it when you are ready.'
            : isFailed
              ? 'To ask how to fix this, open a chat first and run the report from there.'
              : 'To ask about these results, copy the numbers and paste them into a chat.'}
        </p>
      </div>
      {isFailed && (
        <div className="grid gap-1">
          <Fold label="Show the error">
            <div className="text-xs">
              <Output label={`Error in step ${outcome.failedAt + 1} of the code`} failed>
                {outcome.error}
              </Output>
            </div>
          </Fold>
          {outcome.results.length > 0 && (
            <Fold label="Show what it made before the error">
              <p className="text-sm font-medium">
                These are not the full results, so don't use them on their own.
              </p>
              <Parts results={outcome.results} />
            </Fold>
          )}
        </div>
      )}
    </section>
  );
};

export default ReportResult;
