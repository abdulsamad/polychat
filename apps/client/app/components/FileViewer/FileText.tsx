import { startTransition, useEffect, useRef, useState } from 'react';
import { DownloadIcon, InfoIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { DEMO_FILE_PROBLEM, DemoFileError } from '@/utils/demo-files';
import { downloadAttachment } from '@/utils/download-attachment';
import { readTextOfFile } from '@/utils/file-text';
import type { FileText as Text, FileTextProblem, FileTextResult } from '@/utils/file-text/read';
import { HOSTED_DOCUMENT_CHARS, isTextFile } from '@/utils/python/chat-files';
import { markLanding } from '@/utils/landing-mark';
import { findInText } from '@/utils/message-landing';
import { FILE_MISSING_TEXT } from '@/utils/stored-files';
import type { SearchSnippet } from '@/utils/thread-search';
import { FilePart, markClassNames } from './pieces';

const problems: Record<FileTextProblem, { title: string; detail: string }> = {
  missing: { title: FILE_MISSING_TEXT, detail: 'Attach it again to read it.' },
  'not-loaded': DEMO_FILE_PROBLEM,
  damaged: {
    title: "This file can't be read",
    detail: 'It may be damaged or locked with a password. You can still download it.',
  },
  'too-slow': {
    title: 'This took too long, so it was stopped',
    detail: 'You can still download the file.',
  },
  unavailable: {
    title: "The file couldn't be opened here",
    detail: 'Reload the page and try again, or download the file.',
  },
};

const countPictures = (count: number, hasRepeats: boolean) =>
  count === 1 ? '1 picture' : `${count.toLocaleString()} ${hasRepeats ? 'different ' : ''}pictures`;

const Problem = ({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
}) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-1 px-4 text-center">
    <h3 className="font-semibold">{title}</h3>
    {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
    {onRetry && (
      <Button
        type="button"
        variant="outline"
        className="mt-3 pointer-coarse:h-11"
        onClick={onRetry}>
        Try again
      </Button>
    )}
  </div>
);

/** What the text lacks, so nobody takes it for the whole file. */
const Notes = ({ text }: { text: Text }) => {
  const { pictures, hasRepeatedPictures, hasChanges, authors, hasHiddenText, chars } = text;
  const notes = [
    pictures > 0 && (
      <>
        {countPictures(pictures, hasRepeatedPictures)} not shown. On your own key, models that read
        images can see most pictures.
      </>
    ),
    hasChanges && (
      <>
        Tracked changes
        {authors.length > 0 && (
          <>
            {' by '}
            <bdi>{authors.slice(0, 3).join(', ')}</bdi>
            {authors.length > 3 && ' and others'}
          </>
        )}
        : <ins className={markClassNames.added}>added</ins> and{' '}
        <del className={markClassNames.deleted}>deleted</del> text.
      </>
    ),
    hasHiddenText && 'Text that is hidden in the file is left out, here and for models.',
    chars > HOSTED_DOCUMENT_CHARS && 'A long text: some models get only the start of it.',
  ].filter(Boolean);
  if (!notes.length) return null;
  return (
    <ul className="grid gap-1 text-sm text-muted-foreground">
      {notes.map((note, at) => (
        <li key={at} className="[overflow-wrap:anywhere]">
          {note}
        </li>
      ))}
    </ul>
  );
};

const PartNote = () => (
  <Alert role="note">
    <InfoIcon aria-hidden="true" className="size-4" />
    <AlertDescription>
      This is only the start of the file. Download it to read the rest.
    </AlertDescription>
  </Alert>
);

/** Parts are added a few at a time, so a long file never holds up the page. */
const useGrowingCount = (total: number) => {
  const [count, setCount] = useState(2);
  useEffect(() => {
    if (count >= total) return;
    const timer = setTimeout(() => startTransition(() => setCount(count + 3)), 20);
    return () => clearTimeout(timer);
  }, [count, total]);
  return Math.min(count, total);
};

const Parts = ({ parts, find }: Pick<Text, 'parts'> & { find?: SearchSnippet }) => {
  const count = useGrowingCount(parts.length);
  const box = useRef<HTMLDivElement>(null);
  const isAll = count === parts.length;
  useEffect(() => {
    const view = box.current?.closest<HTMLElement>('[role="region"]');
    // Once all of it is there, as the words can be in it more than once. Not if it was scrolled.
    if (!isAll || !find || !box.current || !view || view.scrollTop > 0) return;
    const landing = findInText(box.current, find);
    if (!landing) return;
    let frame = 0;
    // Parts that weren't drawn yet have a guessed height, so the words move as they are.
    const settle = (left: number) => {
      const top = landing.place.getBoundingClientRect().top - view.getBoundingClientRect().top;
      view.scrollTop += top - view.clientHeight / 3;
      if (left) frame = requestAnimationFrame(() => settle(left - 1));
    };
    settle(10);
    const clearMark = markLanding(landing, () => null, true);
    return () => {
      cancelAnimationFrame(frame);
      clearMark();
    };
  }, [find, isAll]);
  return (
    <div ref={box} className="min-w-0 text-[0.9375rem] leading-relaxed">
      {parts.slice(0, count).map((pieces, at) => (
        <FilePart key={at} pieces={pieces} />
      ))}
    </div>
  );
};

const FileText = ({ attachment, find }: { attachment: ImageAttachment; find?: SearchSnippet }) => {
  const [result, setResult] = useState<FileTextResult>();
  const [attempt, setAttempt] = useState(0);
  const isPlain = isTextFile(attachment);

  useEffect(() => {
    const controller = new AbortController();
    const show = (next: FileTextResult) => {
      if (!controller.signal.aborted) setResult(next);
    };
    readTextOfFile(attachment, controller.signal).then(show, (error) => {
      console.error('Failed to open a file:', error);
      show({ problem: error instanceof DemoFileError ? 'not-loaded' : 'unavailable' });
    });
    return () => controller.abort();
  }, [attachment, attempt]);

  const problem = result && 'problem' in result ? result.problem : undefined;
  const text = result && 'parts' in result ? result : undefined;
  const isEmpty = text && !text.hasWords;
  return (
    <>
      <p role="status" className="sr-only">
        {problem ? problems[problem].title : text ? '' : 'Reading the file'}
      </p>
      {!result && (
        <p
          aria-hidden="true"
          className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          Reading the file
        </p>
      )}
      {result && problem !== 'missing' && problem !== 'not-loaded' && (
        <div className="mb-5 grid gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit gap-1.5 pointer-coarse:h-11"
            onClick={() => void downloadAttachment(attachment)}>
            <DownloadIcon className="size-4" aria-hidden="true" />
            Download
          </Button>
          {text && !isEmpty && <Notes text={text} />}
          {text && !text.isWhole && <PartNote />}
        </div>
      )}
      {problem && (
        <Problem
          {...problems[problem]}
          onRetry={
            problem === 'not-loaded'
              ? () => {
                  setResult(undefined);
                  setAttempt((count) => count + 1);
                }
              : undefined
          }
        />
      )}
      {isEmpty && (
        <Problem
          title={isPlain ? 'This file is empty' : 'There is no text in this file'}
          detail={
            text.pictures
              ? `It has ${countPictures(text.pictures, text.hasRepeatedPictures)}, which can't be shown here. Download the file to see ${text.pictures === 1 ? 'it' : 'them'}.`
              : undefined
          }
        />
      )}
      {text && !isEmpty && (
        <>
          <Parts parts={text.parts} find={find} />
          {!text.isWhole && (
            <div className="mt-6">
              <PartNote />
            </div>
          )}
        </>
      )}
    </>
  );
};

export default FileText;
