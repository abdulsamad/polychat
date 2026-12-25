import { BanIcon, InfoIcon, TriangleAlertIcon } from 'lucide-react';

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { FactLine, FactTable } from '@/utils/saved-reports/facts';
import { countOf, type Difference } from '@/utils/saved-reports/words';
import Fold from './Fold';

const levels = {
  stop: { name: 'Problem: ', icon: <BanIcon className="text-destructive" /> },
  warn: {
    name: 'Check: ',
    icon: <TriangleAlertIcon className="text-amber-600 dark:text-amber-400" />,
  },
  note: { name: 'Note: ', icon: <InfoIcon className="text-muted-foreground" /> },
};

export const DifferenceList = ({ differences }: { differences: readonly Difference[] }) => (
  <ul className="grid gap-3">
    {differences.map(({ level, title, detail }) => (
      <li key={`${title}${detail}`} className="flex min-w-0 gap-2.5 text-sm">
        <span aria-hidden="true" className="mt-0.5 shrink-0 [&_svg]:size-4">
          {levels[level].icon}
        </span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="sr-only">{levels[level].name}</span>
          <span className={level === 'note' ? 'text-muted-foreground' : 'font-medium'}>
            {title}
          </span>
          {detail && <span className="block text-muted-foreground">{detail}</span>}
        </span>
      </li>
    ))}
  </ul>
);

/** More would push what comes after it off a phone's screen. */
const MAX_LINES = 5;
const cell = 'py-2 align-top whitespace-normal [overflow-wrap:anywhere]';

const Parts = ({ parts }: { parts: readonly string[] }) =>
  parts.map((part, at) => (
    <span key={at} className="block">
      {part}
    </span>
  ));

const Lines = ({ lines }: { lines: readonly FactLine[] }) =>
  lines.map(({ label, now, before, isMarked }, at) => (
    <TableRow
      key={at}
      data-marked={isMarked || undefined}
      className="hover:bg-transparent data-[marked]:bg-amber-500/10">
      <TableHead scope="row" className={`${cell} h-auto pl-3 text-foreground`}>
        {isMarked && (
          <TriangleAlertIcon
            role="img"
            aria-label="Check this"
            className="mr-1 mb-0.5 inline size-3.5 text-amber-600 dark:text-amber-400"
          />
        )}
        {label}
      </TableHead>
      <TableCell className={cell}>
        <Parts parts={now} />
      </TableCell>
      <TableCell className={`${cell} pr-3 text-muted-foreground`}>
        <Parts parts={before} />
      </TableCell>
    </TableRow>
  ));

interface FactsProps {
  tables: readonly FactTable[];
  now: string;
  before: string;
}

const Facts = ({
  table: { name, lines },
  now,
  before,
}: { table: FactTable } & Omit<FactsProps, 'tables'>) => (
  <Table className="table-fixed text-xs">
    <TableCaption className="sr-only">
      {name ? `"${name}" in ` : ''}
      {now} beside {before}, which this report was made with
    </TableCaption>
    <TableHeader>
      <TableRow className="hover:bg-transparent">
        <TableHead className={`${cell} h-auto w-[26%] pl-3`}>
          {name ?? <span className="sr-only">What</span>}
        </TableHead>
        <TableHead className={`${cell} h-auto text-foreground`}>{now}</TableHead>
        <TableHead className={`${cell} h-auto pr-3 font-normal`}>
          {before === now ? 'The first file' : `${before}, the first file`}
        </TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <Lines lines={lines} />
    </TableBody>
  </Table>
);

/** The new file beside the first one. */
export const FactTables = ({ tables, ...names }: FactsProps) =>
  tables.map((table, at) => {
    const more = table.lines.slice(MAX_LINES);
    return (
      <div key={at} className="grid min-w-0 gap-1">
        <div className="min-w-0 overflow-hidden rounded-xl border border-border/70">
          <Facts table={{ ...table, lines: table.lines.slice(0, MAX_LINES) }} {...names} />
        </div>
        {more.length > 0 && (
          <Fold label={`Show ${countOf(more.length, 'more column')}`}>
            <div className="min-w-0 overflow-hidden rounded-xl border border-border/70">
              <Facts table={{ ...table, lines: more }} {...names} />
            </div>
          </Fold>
        )}
      </div>
    );
  });
