import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDownIcon, DownloadIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils';
import { cleanText } from '@/utils/data-check/values';
import { downloadAttachment } from '@/utils/download-attachment';
import { isCsv } from '@/utils/python/chat-files';
import {
  openSheets,
  type BookData,
  type OpenSheets,
  type SheetAnswer,
  type SheetData,
} from '@/utils/sheet-view';
import { countOn, getColumnAxis, getRowAxis } from '@/utils/sheet-view/layout';
import FileProblem, { problems } from './FileProblem';
import SheetGrid, { type SheetPlace } from './SheetGrid';

/** Where each sheet is being looked at. Kept outside, as the view starts anew on a phone's turn. */
export interface SheetReading {
  places: Map<number, SheetPlace>;
  hadFocus?: boolean;
}

/** The sheet that opens first may be far along the row of them. */
const showTab = (tab: HTMLElement | null) =>
  tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

const describeDoubts = (doubts: SheetData['doubts']) => {
  if (!doubts) return [];
  const { hasCutCells, isUnsureEncoding, openQuote, longRows } = doubts;
  return [
    hasCutCells && 'Very long cells are cut. Download the file to see all of them.',
    isUnsureEncoding && 'Letters may be wrong, as the file uses an older text format.',
    openQuote &&
      `A quote in row ${openQuote.toLocaleString()} never closes, so cells may be wrong from there.`,
    longRows > 0 &&
      `${longRows.toLocaleString()} ${longRows === 1 ? 'row has' : 'rows have'} more cells than there are headings, so some may be in the wrong column.`,
  ];
};

const describeMissing = (sheet: SheetData) => {
  const shownRows = countOn(getRowAxis(sheet));
  const shownColumns = countOn(getColumnAxis(sheet));
  return [
    (!sheet.isWhole || shownRows < sheet.lastRow) &&
      `Only the first ${Math.min(sheet.lastRow, shownRows).toLocaleString()} rows are shown here. Download the file to see the rest.`,
    shownColumns <= sheet.lastColumn &&
      `Only the first ${shownColumns.toLocaleString()} columns are shown here.`,
    ...describeDoubts(sheet.doubts),
    sheet.isMissingStyles &&
      'This file has too many styles to read, so dates and percentages may show as plain numbers.',
    sheet.hasDrawings && "Charts and pictures aren't shown.",
    sheet.hasRuleColors && "Colors from rules and table styles aren't shown.",
  ]
    .filter(Boolean)
    .join(' ');
};

/** What the selected cell holds, in two lines until it is opened. */
const CellBar = ({ name, value }: { name: string; value: string }) => {
  const text = useRef<HTMLParagraphElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  useLayoutEffect(() => {
    const element = text.current;
    if (!element || isOpen) return;
    const measure = () => setIsCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [value, isOpen]);

  return (
    <>
      <span className="min-w-10 shrink-0 py-1 text-sm leading-5 font-medium tabular-nums">
        {name}
      </span>
      <p
        ref={text}
        aria-label="What the cell holds"
        className={cn(
          'min-w-0 flex-1 py-1 text-sm leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground select-text',
          isOpen ? 'self-stretch overflow-y-auto overscroll-contain' : 'max-h-full overflow-hidden'
        )}
        data-vaul-no-drag={isOpen || undefined}>
        {value}
      </p>
      {(isCut || isOpen) && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-mr-2 size-8 shrink-0 pointer-coarse:size-11 short:size-9"
          aria-expanded={isOpen}
          aria-label="Show all of the cell"
          title={isOpen ? 'Show less' : 'Show all of the cell'}
          onClick={() => setIsOpen(!isOpen)}>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              'transition-transform motion-reduce:transition-none',
              isOpen && 'rotate-180'
            )}
          />
        </Button>
      )}
    </>
  );
};

interface SheetViewProps {
  attachment: ImageAttachment;
  /** Kept up to date. */
  reading: SheetReading;
  /** The sheet picked here or in the check, once one was. */
  picked?: number;
  onPick: (at: number) => void;
}

/** An Excel file's sheets as they look, or a CSV file as one sheet. */
const SheetView = ({ attachment, reading, picked, onPick }: SheetViewProps) => {
  const [at, setAt] = useState(picked);
  const [attempt, setAttempt] = useState(0);
  const [book, setBook] = useState<BookData>();
  const [answer, setAnswer] = useState<{ asked?: number; result: SheetAnswer }>();
  const [cell, setCell] = useState({ name: '', value: '' });
  const file = useRef<OpenSheets>(undefined);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opened = openSheets(attachment);
    file.current = opened;
    return () => opened.close();
  }, [attachment, attempt]);

  useEffect(() => {
    let isCurrent = true;
    void file.current?.read(at).then((result) => {
      if (!isCurrent) return;
      if ('book' in result) setBook(result.book);
      setAnswer({ asked: at, result });
    });
    return () => {
      isCurrent = false;
    };
  }, [at, attachment, attempt]);

  const result = answer && answer.asked === at ? answer.result : undefined;
  const problem = result && 'problem' in result ? result.problem : undefined;
  const opened = result && 'sheet' in result ? result : undefined;
  const sheet = opened?.sheet;
  const isEmpty = sheet && !sheet.rows.length && !sheet.merges.length;
  const isChart = book?.sheets.find((each) => each.at === opened?.at)?.isChart;

  // So the arrow keys move in the sheet at once.
  const hasGrid = Boolean(sheet && !isEmpty);
  useEffect(() => {
    if (!hasGrid || reading.hadFocus) return;
    reading.hadFocus = true;
    const dialog = box.current?.closest('[role=dialog]');
    if (dialog?.contains(document.activeElement))
      box.current?.querySelector<HTMLElement>('[role=grid]')?.focus({ preventScroll: true });
  }, [hasGrid, reading]);

  const getPlace = (sheetAt: number) => {
    let place = reading.places.get(sheetAt);
    if (!place) reading.places.set(sheetAt, (place = { x: 0, y: 0, row: 1, column: 0, zoom: 1 }));
    return place;
  };
  // It lays out every row, which is too much for each press of an arrow key.
  const missing = useMemo(() => (sheet ? describeMissing(sheet) : ''), [sheet]);
  const current = opened?.at ?? at;
  // The one it opened on by itself is not read again.
  if (picked !== undefined && picked !== current) setAt(picked);
  const isThere = problem !== 'missing' && problem !== 'not-loaded';

  return (
    <div ref={box} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <p role="status" className="sr-only">
        {problem ? problems[problem].title : result ? '' : 'Opening the sheet'}
      </p>
      {(book || problem) && isThere && (
        <div className="flex max-h-12 min-h-12 shrink-0 items-center gap-3 border-b pr-2 pl-4 has-aria-expanded:max-h-[40%] has-aria-expanded:items-start short:max-h-10 short:min-h-10 short:has-aria-expanded:max-h-[60%]">
          {hasGrid && <CellBar name={cell.name} value={cell.value} />}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-auto size-8 shrink-0 pointer-coarse:size-11 short:size-9"
            aria-label="Download"
            title="Download"
            onClick={() => void downloadAttachment(attachment)}>
            <DownloadIcon aria-hidden="true" />
          </Button>
        </div>
      )}
      {!result && (
        <p
          aria-hidden="true"
          className="m-auto flex items-center gap-2 text-sm text-muted-foreground delay-200 duration-150 fill-mode-backwards animate-in fade-in-0">
          <Spinner className="size-4" />
          Opening the sheet
        </p>
      )}
      {problem && (
        <FileProblem
          {...problems[problem]}
          onRetry={
            problem === 'not-loaded' || problem === 'unavailable'
              ? () => {
                  setAnswer(undefined);
                  setAttempt((count) => count + 1);
                }
              : undefined
          }
        />
      )}
      {isEmpty && (
        <FileProblem
          title={
            isChart
              ? 'This sheet is a chart'
              : isCsv(attachment)
                ? 'This file is empty'
                : 'This sheet is empty'
          }
          detail={
            isChart
              ? "Charts can't be shown here. Download the file to see it."
              : sheet.hasDrawings
                ? "It has only charts or pictures, which can't be shown here."
                : undefined
          }
        />
      )}
      {opened && hasGrid && (
        <>
          <SheetGrid
            key={opened.at}
            data={opened.sheet}
            name={cleanText(
              book?.sheets.find((each) => each.at === opened.at)?.name || attachment.name || '',
              100
            )}
            place={getPlace(opened.at)}
            onSelect={setCell}
          />
        </>
      )}
      <div className="flex shrink-0 flex-col short:flex-row short:items-center short:justify-between short:border-t">
        {hasGrid && missing && (
          <p className="shrink-0 border-t px-4 py-2 text-xs text-muted-foreground short:order-last short:max-w-1/2 short:border-0 short:py-1">
            {missing}
          </p>
        )}
        {book && (book.sheets.length > 1 || book.hiddenCount > 0) && (
          <div className="flex shrink-0 items-center gap-3 overflow-x-auto border-t px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] short:min-w-0 short:shrink short:border-0 short:py-1">
            <div role="group" aria-label="Sheets" className="flex gap-1">
              {book.sheets.map((each) => (
                <Button
                  key={each.at}
                  type="button"
                  variant="ghost"
                  aria-pressed={each.at === current}
                  ref={each.at === current ? showTab : undefined}
                  className="h-8 max-w-56 px-3 aria-pressed:bg-accent aria-pressed:text-accent-foreground pointer-coarse:h-11 short:h-9"
                  onClick={() => onPick(each.at)}>
                  <span className="truncate">{cleanText(each.name, 100) || 'Sheet'}</span>
                </Button>
              ))}
            </div>
            {book.hiddenCount > 0 && (
              <p className="shrink-0 text-xs text-muted-foreground">
                {book.hiddenCount} hidden {book.hiddenCount === 1 ? 'sheet' : 'sheets'}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default SheetView;
