import { memo, useMemo, useState } from 'react';
import type { ImageAttachment } from 'utils';
import { CircleCheckIcon, InfoIcon, MessageSquarePlusIcon } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useDataCheckState } from '@/hooks/useDataCheck';
import { cn } from '@/utils';
import { requestDataCheck, stopDataCheck } from '@/utils/data-check';
import {
  askAbout,
  countOf,
  describeFailure,
  describeFinding,
  describeHint,
  describePart,
  describeSize,
  splitFindings,
  type FindingText,
} from '@/utils/data-check/describe';
import type { DataCheck, TableName } from '@/utils/data-check/types';
import { cleanText } from '@/utils/data-check/values';
import { isParquet, isSpreadsheet } from '@/utils/python/chat-files';
import ColumnTable from './ColumnTable';

const FIRST_LINES = 4;

const AskButton = ({
  label,
  about,
  isQuiet,
  onClick,
}: {
  label: string;
  /** What tells it apart from the others, for screen readers. */
  about?: string;
  isQuiet?: boolean;
  onClick: () => void;
}) => (
  <Button
    type="button"
    variant={isQuiet ? 'ghost' : 'outline'}
    size="sm"
    aria-label={about && `${label}: ${about}`}
    title="Puts a question in your message. You send it when you are ready."
    className={cn(
      'shrink-0 gap-1.5 pointer-coarse:h-11',
      // Its text lines up with the finding's on phones, and with the card's edge beside it.
      isQuiet && '-ml-3 text-primary sm:-mt-1.5 sm:-mr-2 sm:ml-0'
    )}
    onClick={onClick}>
    <MessageSquarePlusIcon className="size-3.5" aria-hidden="true" />
    {label}
  </Button>
);

const FindingRow = ({ finding, onAsk }: { finding: FindingText; onAsk?: () => void }) => {
  const [showsAll, setShowsAll] = useState(false);
  const { title, why, lines } = finding;
  const shown = showsAll ? lines : lines.slice(0, FIRST_LINES);
  return (
    <li className="flex min-w-0 flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h4 className="font-medium text-foreground">{title}</h4>
        {lines.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm text-foreground/85 [overflow-wrap:anywhere]">
            {shown.map(({ column, text }, at) => (
              <li key={at}>
                {column && <span className="font-medium">{column}</span>}
                {column && text && ': '}
                {text}
              </li>
            ))}
          </ul>
        )}
        {lines.length > FIRST_LINES && (
          <Button
            type="button"
            variant="link"
            size="sm"
            aria-expanded={showsAll}
            className="h-auto self-start p-0 pointer-coarse:h-11"
            onClick={() => setShowsAll(!showsAll)}>
            {showsAll ? 'Show fewer' : `Show ${lines.length - FIRST_LINES} more`}
          </Button>
        )}
        <p className="text-sm text-muted-foreground">{why}</p>
      </div>
      {onAsk && (
        <div className="flex">
          <AskButton isQuiet label="Ask about this" about={title} onClick={onAsk} />
        </div>
      )}
    </li>
  );
};

const Findings = ({
  check,
  fileName,
  onAsk,
}: {
  check: DataCheck;
  fileName: string;
  onAsk?: (text: string) => void;
}) => {
  const groups = useMemo(() => {
    const { things, notes } = splitFindings(check.findings);
    return [
      { title: `${countOf(things.length, 'thing')} to check`, found: things },
      { title: 'Good to know', found: notes },
    ].flatMap(({ title, found }) =>
      found.length
        ? {
            title,
            findings: found.map((finding) => ({
              kind: finding.kind,
              ...describeFinding(finding, check.source),
            })),
          }
        : []
    );
  }, [check]);
  if (!check.rows && !groups.length) return null;
  if (!groups.length) {
    return (
      <section className="flex gap-3 rounded-xl border bg-card p-4">
        <CircleCheckIcon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-semibold">
            Nothing odd found
            {check.share !== undefined
              ? ` in the first ${countOf(check.rows, 'row')}`
              : check.tables.length > 1 && ` in this ${check.source === 'json' ? 'list' : 'sheet'}`}
          </h3>
          <p className="text-sm text-muted-foreground">
            No blank cells, {check.sameRows === 0 && 'repeated rows, '}mixed or misread values, or
            values far from the rest.
          </p>
        </div>
      </section>
    );
  }
  return groups.map(({ title, findings }) => (
    <section key={title} className="flex flex-col gap-4">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        {onAsk && findings.length > 1 && (
          <AskButton
            label="Ask about all"
            about={groups.length > 1 ? title : undefined}
            onClick={() => onAsk(askAbout(fileName, check, findings))}
          />
        )}
      </div>
      <ul className="flex flex-col divide-y rounded-xl border bg-card p-4">
        {findings.map((finding) => (
          <FindingRow
            key={finding.kind}
            finding={finding}
            onAsk={onAsk && (() => onAsk(askAbout(fileName, check, [finding])))}
          />
        ))}
      </ul>
    </section>
  ));
};

const TablePicker = ({
  tables,
  value,
  isSheet,
  onChange,
}: {
  tables: TableName[];
  value: number;
  isSheet: boolean;
  onChange: (table: number) => void;
}) => (
  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
    <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger
        aria-label={isSheet ? 'Sheet' : 'List'}
        className="w-auto max-w-full min-w-40 gap-2 pointer-coarse:h-11">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-w-[calc(100vw-2rem)]">
        {tables.map(({ name, isHidden }, at) => (
          <SelectItem key={at} value={String(at)} className="pointer-coarse:min-h-11">
            {cleanText(name, 100) || 'The whole file'}
            {isHidden && ' (hidden)'}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    <p className="text-sm text-muted-foreground">
      {isSheet
        ? `${countOf(tables.length, 'sheet')}, each checked on its own`
        : `${countOf(tables.length, 'list')} in this file, each checked on its own`}
    </p>
  </div>
);

interface DataCheckReportProps {
  attachment: ImageAttachment;
  table?: number;
  onTableChange: (table: number, isHidden?: boolean) => void;
  onAsk?: (text: string) => void;
  isFromRun?: boolean;
}

const DataCheckReport = ({
  attachment,
  table,
  onTableChange,
  onAsk,
  isFromRun,
}: DataCheckReportProps) => {
  const state = useDataCheckState(attachment, table);
  // The list of sheets stays while another one is checked, and focus with it.
  const first = useDataCheckState(attachment);
  const firstCheck =
    first?.status === 'done' && 'check' in first.result ? first.result.check : undefined;
  const isSheet = isSpreadsheet(attachment);
  const result = state?.status === 'done' ? state.result : undefined;
  const check = result && 'check' in result ? result.check : undefined;
  const failure =
    result && 'failure' in result
      ? describeFailure(result.failure, isFromRun, isParquet(attachment) ? 'parquet' : undefined)
      : undefined;
  const part = check && describePart(check, isFromRun);
  const findsSameRows = check?.findings.some(({ kind }) => /^(?:same|empty)-rows$/.test(kind));
  const isStopped = state?.status === 'stopped';

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-x-hidden overflow-y-auto overscroll-contain p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] select-text sm:p-5"
      // Reachable with the keyboard even when nothing in it can be pressed.
      tabIndex={0}
      role="region"
      aria-label={`Check of ${cleanText(attachment.name, 200)}`}>
      <p role="status" className="sr-only">
        {result ? (failure?.title ?? describeHint(result)) : isStopped ? 'Stopped' : 'Checking'}
      </p>
      {firstCheck && firstCheck.tables.length > 1 && (
        <TablePicker
          tables={firstCheck.tables}
          value={table ?? firstCheck.table}
          isSheet={isSheet}
          onChange={(at) => onTableChange(at, firstCheck.tables[at]?.isHidden)}
        />
      )}
      {!result && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-sm text-muted-foreground">
          <p className="flex items-center gap-2">
            {!isStopped && <Spinner aria-hidden="true" className="size-4" />}
            {isStopped ? 'Stopped before it was done.' : 'Checking the file'}
          </p>
          <Button
            type="button"
            variant="outline"
            className="pointer-coarse:h-11"
            onClick={() =>
              isStopped
                ? requestDataCheck({ attachment, table }, true)
                : stopDataCheck({ attachment, table })
            }>
            {isStopped ? 'Check again' : 'Stop'}
          </Button>
        </div>
      )}
      {failure && (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 px-4 text-center">
          <h3 className="font-semibold">{failure.title}</h3>
          <p className="text-sm text-muted-foreground">{failure.detail}</p>
          {result && 'failure' in result && result.failure === 'not-loaded' && (
            <Button
              type="button"
              variant="outline"
              className="mt-3 pointer-coarse:h-11"
              onClick={() => requestDataCheck({ attachment, table }, true)}>
              Try again
            </Button>
          )}
        </div>
      )}
      {check && (
        <>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">
            {describeSize(check)}
          </p>
          {/* Too few different values for a repeat to mean anything, so it is no finding. */}
          {check.sameRows && check.columnCount > 1 && !findsSameRows ? (
            <p className="-mt-4 text-sm text-muted-foreground">
              {countOf(check.sameRows, 'row')} the same as an earlier one, as expected with so few
              different values.
            </p>
          ) : null}
          {part && (
            <Alert role="note">
              <InfoIcon aria-hidden="true" className="size-4" />
              <AlertDescription>{part}</AlertDescription>
            </Alert>
          )}
          {!check.rows && (
            <p className="text-sm text-muted-foreground">
              {check.columnCount
                ? 'There are headings but no rows below them.'
                : `There is nothing ${check.source === 'sheet' ? 'on this sheet' : 'in this file'}.`}
            </p>
          )}
          <Findings check={check} fileName={attachment.name} onAsk={onAsk} />
          {check.columns.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2">
              <h3 className="font-semibold">Columns</h3>
              <ColumnTable check={check} />
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default memo(DataCheckReport);
