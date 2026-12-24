import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { columnTypeNames, countOf, describeColumn, formatIn } from '@/utils/data-check/describe';
import type { ColumnSummary, DataCheck } from '@/utils/data-check/types';

const FIRST_SHOWN = 40;

/** How a column's values are spread. The words beside it say the same to a screen reader. */
const Spread = ({ column }: { column: ColumnSummary }) => {
  const { bins = [], leftOut = 0 } = column.numbers ?? {};
  if (bins.length < 2) return null;
  const most = Math.max(...bins.map(({ count }) => count));
  const format = formatIn(column);
  return (
    <div aria-hidden="true" className="w-full max-w-60">
      <div className="flex h-9 items-end gap-0.5 border-b border-border">
        {bins.map(({ from, to, count }) => (
          <span
            key={from}
            title={`${from === to ? format(from) : `${format(from)} to ${format(to)}`}: ${countOf(count, 'value')}`}
            className="flex h-full flex-1 items-end">
            <span
              className="w-full rounded-t-[3px] bg-(--plot-1)"
              style={{ height: count ? `max(2px, ${(count / most) * 100}%)` : 0 }}
            />
          </span>
        ))}
      </div>
      {leftOut > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          Drawn without {countOf(leftOut, 'far-off value')}
        </p>
      )}
    </div>
  );
};

/** Not for a column of names or IDs where a few happen to repeat. */
const showsTopValues = ({ values = [], distinct }: ColumnSummary, present: number) =>
  distinct > 1 && values.length > 1 && values[0].count > 1 && values[0].count / present >= 0.02;

const TopValues = ({ column, present }: { column: ColumnSummary; present: number }) => {
  const { values = [], distinct } = column;
  if (!showsTopValues(column, present)) return null;
  const rest = distinct - values.length;
  return (
    <ul className="flex w-full max-w-72 flex-col gap-1.5 text-xs">
      {values.map(({ text, count }, at) => (
        <li key={at} className="grid grid-cols-[minmax(0,1fr)_3.5rem_auto] items-center gap-2">
          <span className="truncate text-foreground" title={text}>
            {text}
          </span>
          <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full min-w-0.5 rounded-full bg-(--plot-1)"
              style={{ width: `${(count / present) * 100}%` }}
            />
          </span>
          <span className="min-w-8 text-right text-muted-foreground tabular-nums">
            {count.toLocaleString()}
          </span>
        </li>
      ))}
      {rest > 0 && <li className="text-muted-foreground">and {countOf(rest, 'other value')}</li>}
    </ul>
  );
};

const describeBlank = (missing: number, rows: number) =>
  missing
    ? `${missing.toLocaleString()} (${missing / rows < 0.01 ? '<1' : Math.round((missing / rows) * 100)}%)`
    : 'None';

const ColumnTable = ({ check: { columns, ...check } }: { check: DataCheck }) => {
  // Columns are told without a total row.
  const rows = check.rows - (check.leftOutRows ?? 0);
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? columns : columns.slice(0, FIRST_SHOWN);
  return (
    <>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="w-[42%] pl-0 sm:w-[30%]">
              Column
            </TableHead>
            {/* On phones these two are under the name, so the table never scrolls sideways. */}
            <TableHead scope="col" className="hidden w-24 sm:table-cell">
              Type
            </TableHead>
            <TableHead scope="col" className="hidden w-28 text-right sm:table-cell">
              Blank
            </TableHead>
            <TableHead scope="col" className="pr-0 sm:pl-6">
              What&apos;s in it
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((column, at) => (
            <TableRow key={at} className="hover:bg-transparent">
              <TableHead
                scope="row"
                className="h-auto py-3 pl-0 align-top font-medium text-foreground [overflow-wrap:anywhere]">
                {column.name}
                {column.isUnnamed && (
                  <span className="block text-xs font-normal text-muted-foreground">
                    No heading
                  </span>
                )}
                <span className="mt-0.5 block text-xs font-normal text-muted-foreground sm:hidden">
                  {columnTypeNames[column.type]}
                  {column.missing > 0 && (
                    <span className="block">{describeBlank(column.missing, rows)} blank</span>
                  )}
                </span>
              </TableHead>
              <TableCell className="hidden py-3 align-top text-muted-foreground sm:table-cell">
                {columnTypeNames[column.type]}
              </TableCell>
              <TableCell className="hidden py-3 text-right align-top text-muted-foreground tabular-nums sm:table-cell">
                {rows ? describeBlank(column.missing, rows) : '-'}
              </TableCell>
              <TableCell className="py-3 pr-0 align-top sm:pl-6">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Spread column={column} />
                  {describeColumn(column, rows).map((line, index) => (
                    <p
                      key={index}
                      className={
                        index
                          ? 'text-xs text-muted-foreground [overflow-wrap:anywhere]'
                          : 'text-foreground [overflow-wrap:anywhere]'
                      }>
                      {line}
                    </p>
                  ))}
                  <TopValues column={column} present={rows - column.missing} />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {/* Stays there once pressed, so focus isn't lost. */}
      {columns.length > FIRST_SHOWN && (
        <Button
          type="button"
          variant="outline"
          aria-expanded={showsAll}
          className="self-start pointer-coarse:h-11"
          onClick={() => setShowsAll(!showsAll)}>
          {showsAll ? 'Show fewer columns' : `Show all ${columns.length.toLocaleString()} columns`}
        </Button>
      )}
    </>
  );
};

export default ColumnTable;
